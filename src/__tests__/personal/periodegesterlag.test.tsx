// @vitest-environment jsdom
/**
 * Musegestene i tidslinjen (#860 del C, #863) over et lite syntetisk
 * rutenett med de samme attributtene som tidslinjen setter
 * (`data-dato-hode`, `tr[data-periodegester]`, `data-mal-person`/`data-mal-dato`).
 * Geometrien er fast: kolonner på 30 px fra x = 100, rader på 30 px fra
 * y = 100. Planen (B) og slippet (D) er spioner; ingenting lagres her.
 * Bare syntetiske medarbeidere.
 */
import { act, cleanup, fireEvent, render } from '@testing-library/react'
import { useRef } from 'react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { DEFAULT_STATUSES } from '@delt/personal/catalog'
import { PERIODESPERRE, type Periodeoperasjon, type Periodeplan } from '@delt/personal/periodeplan'
import type { CalendarEntry, IsoDate, Person } from '@delt/personal/types'
import { drar, settDrag } from '../../personal/kalender/drag'

vi.mock('../../personal/kalender/Kalenderdata', () => {
  const verdi = { today: '2026-12-10' }
  return { useKalender: () => verdi, useKalenderbilde: () => verdi }
})
const { Periodegester } = await import('../../personal/kalender/periodegester/Periodegester')
type Celleinfo = import('../../personal/kalender/visninger/celler').Celleinfo
type Cellehandlinger = import('../../personal/kalender/cellehandlinger').Cellehandlinger

const DAGER: IsoDate[] = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21']
const FOLK: Person[] = [
  { id: 'a', name: 'Alma Berg' },
  { id: 'b', name: 'Jonas Vik' },
] as Person[]
const X0 = 100
const B = 30
const Y0 = 100
const def = (id: string) => DEFAULT_STATUSES.find((s) => s.id === id)!

/** Statusene: Alma Hjemmekontor 15.–17., Jonas Referent 18. */
let statuser: Record<string, string>
let apen: Record<string, boolean>
const forlop = (p: string, d: IsoDate) => {
  const s = statuser[`${p}|${d}`]
  if (!s) return undefined
  let fra = d
  let til = d
  while (statuser[`${p}|${DAGER[DAGER.indexOf(fra) - 1]}`] === s) fra = DAGER[DAGER.indexOf(fra) - 1]!
  while (statuser[`${p}|${DAGER[DAGER.indexOf(til) + 1]}`] === s) til = DAGER[DAGER.indexOf(til) + 1]!
  return { status: s, fra, til, ...(apen[p] ? { apen: true } : {}) }
}
const celle = (p: Person, d: IsoDate): Celleinfo => {
  const s = statuser[`${p.id}|${d}`]
  if (!s) return { type: 'tilstede', arbeidsdag: true, tekst: 'Til stede' }
  const entry = { id: `${p.id}${d}`, personId: p.id, date: d, statusId: s } as CalendarEntry
  return { type: 'status', arbeidsdag: true, entry, def: def(s), tekst: s, endres: true }
}

let ctx: Cellehandlinger
let forhandsvis: ReturnType<typeof vi.fn>
let apne: ReturnType<typeof vi.fn>
let losne: () => void
let klikket: (p: string, d: string) => void
let opptatt: boolean | undefined

const plan = (op: Periodeoperasjon, ekstra: Partial<Periodeplan> = {}): Periodeplan => {
  const fra = op.art === 'flytt' ? op.nyFra : op.art === 'kanter' ? op.fra : '2026-12-14'
  const til = op.art === 'kanter' ? op.til : op.art === 'flytt' ? DAGER[DAGER.indexOf(op.nyFra) + 2]! : fra
  return { operasjon: op, valg: {}, resultat: { fra, til, dager: 3, datoer: [] }, sammenslaas: [], andre: [], overtakelser: [], egneVakter: [], fylles: [], udekket: [], netto: [], tidskonflikter: [], merknadskonflikter: [], sperret: [], trengerValg: [], endring: {} as Periodeplan['endring'], endringer: [], ...ekstra }
}

function Rutenett() {
  const ramme = useRef<HTMLDivElement>(null)
  return (
    <div ref={ramme} data-testid="ramme">
      <table>
        <thead>
          <tr>
            {DAGER.map((d) => (
              <th key={d} data-dato-hode={d} />
            ))}
          </tr>
        </thead>
        <tbody>
          {FOLK.map((p) => (
            <tr key={p.id} data-periodegester="">
              {DAGER.map((d) => (
                <td key={d}>
                  <button type="button" data-mal-person={p.id} data-mal-dato={d} onClick={() => klikket(p.id, d)} />
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      <Periodegester ramme={ramme} dager={DAGER} ctx={ctx} celle={celle} innganger={{ forhandsvis: forhandsvis as never, apne: apne as never, ...(opptatt !== undefined ? { opptatt } : {}) }} />
    </div>
  )
}

const rekt = (x: number, y: number, b: number, h: number) => ({ left: x, top: y, right: x + b, bottom: y + h, width: b, height: h, x, y, toJSON: () => ({}) }) as DOMRect
let original: typeof Element.prototype.getBoundingClientRect

beforeEach(() => {
  statuser = { 'a|2026-12-15': 'hjemmekontor', 'a|2026-12-16': 'hjemmekontor', 'a|2026-12-17': 'hjemmekontor', 'b|2026-12-18': 'referent' }
  apen = {}
  opptatt = undefined
  klikket = vi.fn<(p: string, d: string) => void>()
  forhandsvis = vi.fn((op: Periodeoperasjon) => plan(op))
  apne = vi.fn(() => new Promise<void>((ok) => (losne = ok)))
  ctx = { folk: FOLK, alle: FOLK, vises: () => true, bareLese: () => false, flervalg: false, forlop } as unknown as Cellehandlinger
  original = Element.prototype.getBoundingClientRect
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const el = this as HTMLElement
    if (el.dataset.datoHode) return rekt(X0 + DAGER.indexOf(el.dataset.datoHode) * B, 40, B, 30)
    const knapp = el.querySelector?.(':scope > button[data-mal-dato]') as HTMLElement | null
    if (el.tagName === 'TD' && knapp) return rekt(X0 + DAGER.indexOf(knapp.dataset.malDato!) * B, Y0 + FOLK.findIndex((p) => p.id === knapp.dataset.malPerson) * B, B, B)
    if (el.dataset.testid === 'ramme') return rekt(0, 0, 1000, 600)
    return rekt(0, 0, 0, 0)
  }
  settDrag(false)
})
afterEach(() => {
  Element.prototype.getBoundingClientRect = original
  cleanup()
})

/** Pekerhendelser som jsdom ikke har: en musehendelse med pekerens felt. */
function peker(type: string, el: Element | Window, x: number, y: number, pointerType = 'mouse', taster: MouseEventInit = {}) {
  const e = new MouseEvent(type, { bubbles: true, cancelable: true, button: 0, clientX: x, clientY: y, ...taster })
  Object.defineProperty(e, 'pointerId', { value: 1 })
  Object.defineProperty(e, 'pointerType', { value: pointerType })
  act(() => {
    el.dispatchEvent(e)
  })
}
const knapp = (p: string, d: IsoDate) => document.querySelector<HTMLElement>(`button[data-mal-person="${p}"][data-mal-dato="${d}"]`)!
const midtI = (d: IsoDate) => X0 + DAGER.indexOf(d) * B + B / 2
const radY = (p: string) => Y0 + FOLK.findIndex((x) => x.id === p) * B + B / 2

describe('dra hele perioden (C1)', () => {
  it('et klikk uten drag åpner boblen som før, uten forhåndsvisning', () => {
    render(<Rutenett />)
    const k = knapp('a', '2026-12-16')
    peker('pointerdown', k, midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-16') + 2, radY('a'))
    peker('pointerup', window, midtI('2026-12-16') + 2, radY('a'))
    fireEvent.click(k)
    expect(klikket).toHaveBeenCalledWith('a', '2026-12-16')
    expect(forhandsvis).not.toHaveBeenCalled()
    expect(apne).not.toHaveBeenCalled()
  })

  it('griper midt i perioden, viser forhåndsvisningen og sender flyttingen til D ved slipp', async () => {
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-18'), radY('a') + 40)
    expect(document.documentElement.getAttribute('data-periodegest')).toBe('flytt')
    expect(drar()).toBe(true)
    const op = forhandsvis.mock.calls.at(-1)![0] as Periodeoperasjon
    // Grepet onsdag (én dag inn), sluppet fredag: ny start torsdag.
    expect(op).toMatchObject({ art: 'flytt', nyFra: '2026-12-17', periode: { medarbeider: 'a', status: 'hjemmekontor', fra: '2026-12-15', til: '2026-12-17' } })
    expect(document.querySelector('[data-periodeloft]')).toBeTruthy()
    expect(document.querySelector('[data-periodeopprinnelse]')).toBeTruthy()
    expect(document.querySelector('[data-periodedatoer]')?.textContent).toContain('17.–19. des.')
    expect(document.querySelector('[data-periodedatoer]')?.getAttribute('role')).toBe('status')
    peker('pointerup', window, midtI('2026-12-18'), radY('a'))
    expect(apne).toHaveBeenCalledTimes(1)
    expect(apne.mock.calls[0]![0]).toMatchObject({ art: 'flytt', nyFra: '2026-12-17' })
    expect(apne.mock.calls[0]![1].kilde).toBe('dra')
    expect(apne.mock.calls[0]![1].anker).toBe(knapp('a', '2026-12-17').parentElement)
    // Forhåndsvisningen står til D har avgjort, og klikket etter slippet åpner ikke boblen.
    expect(document.querySelector('[data-periodeopprinnelse]')).toBeTruthy()
    fireEvent.click(knapp('a', '2026-12-18'))
    expect(klikket).not.toHaveBeenCalled()
    await act(async () => losne())
    expect(document.querySelector('[data-periodeopprinnelse]')).toBeNull()
    expect(document.documentElement.hasAttribute('data-periodegest')).toBe(false)
  })

  it('fjerner forhåndsvisningen når periodeflyten feiler, også når den kaster med en gang', async () => {
    apne.mockImplementationOnce(() => Promise.reject(new Error('Lagringen ble avvist')))
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-19'), radY('a'))
    peker('pointerup', window, midtI('2026-12-19'), radY('a'))
    await act(async () => {})
    expect(document.querySelector('[data-periodeloft]')).toBeNull()
    apne.mockImplementationOnce(() => {
      throw new Error('Feil i flyten')
    })
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-19'), radY('a'))
    peker('pointerup', window, midtI('2026-12-19'), radY('a'))
    await act(async () => {})
    expect(document.querySelector('[data-periodeloft]')).toBeNull()
  })

  it('henger aldri: står periodeflyten ledig uten å avgjøre slippet, fjernes forhåndsvisningen', () => {
    vi.useFakeTimers()
    try {
      opptatt = false
      render(<Rutenett />)
      peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
      peker('pointermove', window, midtI('2026-12-19'), radY('a'))
      peker('pointerup', window, midtI('2026-12-19'), radY('a'))
      expect(document.querySelector('[data-periodeloft]')).toBeTruthy()
      act(() => {
        vi.advanceTimersByTime(2000)
      })
      expect(document.querySelector('[data-periodeloft]')).toBeNull()
    } finally {
      vi.useRealTimers()
    }
  })

  it('står så lenge periodeflyten er opptatt (dialog eller lagring)', () => {
    vi.useFakeTimers()
    try {
      opptatt = false
      const { rerender } = render(<Rutenett />)
      peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
      peker('pointermove', window, midtI('2026-12-19'), radY('a'))
      peker('pointerup', window, midtI('2026-12-19'), radY('a'))
      // Periodeflyten viser en dialog eller lagrer.
      opptatt = true
      rerender(<Rutenett />)
      act(() => {
        vi.advanceTimersByTime(10_000)
      })
      expect(document.querySelector('[data-periodeloft]')).toBeTruthy()
    } finally {
      vi.useRealTimers()
    }
  })

  it('Escape avbryter uten å endre noe', () => {
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-19'), radY('a'))
    expect(document.querySelector('[data-periodeloft]')).toBeTruthy()
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))
    })
    expect(document.querySelector('[data-periodeloft]')).toBeNull()
    expect(drar()).toBe(false)
    peker('pointerup', window, midtI('2026-12-19'), radY('a'))
    expect(apne).not.toHaveBeenCalled()
  })

  it('slippes perioden der den var, skjer ingenting', () => {
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-17'), radY('a'))
    peker('pointermove', window, midtI('2026-12-16') + 1, radY('a'))
    peker('pointerup', window, midtI('2026-12-16') + 1, radY('a'))
    expect(apne).not.toHaveBeenCalled()
    expect(document.querySelector('[data-periodeloft]')).toBeNull()
  })

  it('merker konflikter, overtakelser på andres rader og sammenslåing i cellene', () => {
    forhandsvis.mockImplementation((op: Periodeoperasjon) =>
      plan(op, {
        andre: [{ dato: '2026-12-19', status: 'ferie' }],
        overtakelser: [{ dato: '2026-12-18', status: 'referent', fra: 'b', til: 'a', revisjon: 1 }],
        sammenslaas: [{ medarbeider: 'a', status: 'hjemmekontor', fra: '2026-12-21', til: '2026-12-21' }],
      }),
    )
    statuser['a|2026-12-19'] = 'ferie'
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-19'), radY('a'))
    expect(knapp('a', '2026-12-19').parentElement!.getAttribute('data-periodekonflikt')).toBe('egen')
    // Det som står der fra før, navngis i lappen, og pillen har et vindu over det.
    const lapp = document.querySelector('[data-periodedatoer]')?.textContent ?? ''
    expect(lapp).toContain(`Fra før: ${def('ferie').name} 19. des.`)
    expect(lapp).toContain('Slås sammen til 18.–21. des.')
    const innhold = document.querySelector<HTMLElement>('.periodeloft__innhold')!
    expect(innhold.getAttribute('style') ?? '').toMatch(/mask-image: linear-gradient\(to right, #000 0, #000 28px, rgb\(0 0 0 \/ 0\.18\) 28px/)
    expect(knapp('b', '2026-12-18').parentElement!.getAttribute('data-periodekonflikt')).toBe('overtas')
    expect(knapp('a', '2026-12-21').parentElement!.hasAttribute('data-periodesammenslaas')).toBe(true)
    expect(document.querySelectorAll('.periodekontur')).toHaveLength(3)
    expect(document.querySelector('[data-periodedatoer]')?.textContent).toContain('Overtar 1 vakt')
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }))
    })
    expect(document.querySelector('[data-periodekonflikt]')).toBeNull()
  })

  it('viser hvorfor noe ikke kan gjøres', () => {
    forhandsvis.mockImplementation((op: Periodeoperasjon) => plan(op, { sperret: [{ grunn: 'Datoer før i dag kan ikke endres.', hva: 'Velg en dato fra i dag.' }] }))
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-14'), radY('a'))
    expect(document.querySelector('[data-periodeloft]')?.hasAttribute('data-sperret')).toBe(true)
    expect(document.querySelector('[data-periodedatoer]')?.textContent).toContain('Datoer før i dag kan ikke endres.')
  })

  it('merker en annen merknad samme dag som en konflikt i egen rad', () => {
    forhandsvis.mockImplementation((op: Periodeoperasjon) => plan(op, { merknadskonflikter: [{ dato: '2026-12-18', eksisterende: 'Kurs', ny: 'Prosjekt' }] }))
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-17'), radY('a'))
    expect(knapp('a', '2026-12-18').parentElement!.getAttribute('data-periodekonflikt')).toBe('egen')
    expect(document.querySelector('[data-periodedatoer]')?.textContent).toContain(`Annen merknad: ${def('hjemmekontor').name} 18. des.`)
  })

  it('viser ikke en sperre som går over av seg selv (datoene hentes) som «kan ikke»', () => {
    forhandsvis.mockImplementation((op: Periodeoperasjon) => plan(op, { sperret: [PERIODESPERRE.hentes] }))
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-19'), radY('a'))
    expect(document.querySelector('[data-periodeloft]')?.hasAttribute('data-sperret')).toBe(false)
    expect(document.querySelector('[data-periodedatoer]')?.textContent).not.toContain(PERIODESPERRE.hentes.grunn)
  })

  it('en periode på ubestemt tid flyttes ikke med musen', () => {
    apen = { a: true }
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    peker('pointermove', window, midtI('2026-12-19'), radY('a'))
    expect(forhandsvis).not.toHaveBeenCalled()
    expect(document.querySelector('[data-periodeloft]')).toBeNull()
  })

  it('berøring bruker boblen og flyttingen som før', () => {
    render(<Rutenett />)
    peker('pointerdown', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'), 'touch')
    peker('pointermove', window, midtI('2026-12-19'), radY('a'), 'touch')
    expect(forhandsvis).not.toHaveBeenCalled()
  })
})

describe('håndtakene (C2)', () => {
  it('viser håndtakene ved periodens ytterkanter ved hover', () => {
    render(<Rutenett />)
    peker('pointermove', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    expect([...document.querySelectorAll('[data-periodehandtak]')].map((h) => h.getAttribute('data-periodehandtak'))).toEqual(['start', 'slutt'])
    expect(screenRamme().dataset.periodepeker).toBe('flytt')
    peker('pointermove', knapp('a', '2026-12-15'), X0 + B + 2, radY('a'))
    expect(screenRamme().dataset.periodepeker).toBe('start')
    peker('pointermove', knapp('a', '2026-12-17'), X0 + 4 * B - 2, radY('a'))
    expect(screenRamme().dataset.periodepeker).toBe('slutt')
  })

  it('venstre håndtak endrer starten, høyre slutten, og slippet går til D som håndtak', () => {
    render(<Rutenett />)
    // Venstre kant av tirsdag 15.
    peker('pointerdown', knapp('a', '2026-12-15'), X0 + B + 2, radY('a'))
    peker('pointermove', window, midtI('2026-12-14'), radY('a'))
    expect(forhandsvis.mock.calls.at(-1)![0]).toMatchObject({ art: 'kanter', fra: '2026-12-14', til: '2026-12-17' })
    expect(document.documentElement.getAttribute('data-periodegest')).toBe('start')
    peker('pointerup', window, midtI('2026-12-14'), radY('a'))
    expect(apne.mock.calls[0]![1].kilde).toBe('handtak')
  })

  it('en periode på ubestemt tid har bare starthåndtaket, og starten sendes uten til', () => {
    apen = { a: true }
    render(<Rutenett />)
    peker('pointermove', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
    expect([...document.querySelectorAll('[data-periodehandtak]')].map((h) => h.getAttribute('data-periodehandtak'))).toEqual(['start'])
    expect(screenRamme().dataset.periodepeker).toBeUndefined()
    peker('pointerdown', knapp('a', '2026-12-15'), X0 + B + 2, radY('a'))
    peker('pointermove', window, midtI('2026-12-14'), radY('a'))
    const op = forhandsvis.mock.calls.at(-1)![0] as Periodeoperasjon
    expect(op).toMatchObject({ art: 'kanter', fra: '2026-12-14' })
    expect(op).not.toHaveProperty('til')
    expect(document.querySelector('[data-periodedatoer]')?.textContent).toContain('Fra 14. des., på ubestemt tid')
    expect(document.querySelector('[data-periodeloft]')?.hasAttribute('data-videre')).toBe(true)
    peker('pointerup', window, midtI('2026-12-14'), radY('a'))
    expect(apne.mock.calls[0]![0]).toBe(op)
  })

  it('høyre håndtak forkorter perioden', () => {
    render(<Rutenett />)
    const hoyre = X0 + 4 * B - 2
    peker('pointerdown', knapp('a', '2026-12-17'), hoyre, radY('a'))
    peker('pointermove', window, midtI('2026-12-15'), radY('a'))
    expect(forhandsvis.mock.calls.at(-1)![0]).toMatchObject({ art: 'kanter', fra: '2026-12-15', til: '2026-12-15' })
  })
})

describe('pekeren viser det et drag gjør (#892)', () => {
  /** Gesten et drag fra punktet faktisk begynner, eller `undefined`; avbrytes med Esc. */
  function draFra(el: Element, x: number, y: number) {
    peker('pointerdown', el, x, y)
    peker('pointermove', window, x, y + 6)
    const gest = document.documentElement.getAttribute('data-periodegest') ?? undefined
    fireEvent.keyDown(window, { key: 'Escape' })
    peker('pointerup', window, x, y + 6)
    return gest
  }

  it('er den samme som gesten i hvert punkt over radene: perioden, enkeltdagen og de tomme cellene', () => {
    render(<Rutenett />)
    const sett = new Set<string | undefined>()
    for (const p of FOLK) {
      for (let x = X0; x < X0 + DAGER.length * B; x++) {
        const el = knapp(p.id, DAGER[Math.floor((x - X0) / B)]!)
        peker('pointermove', el, x, radY(p.id))
        const viser = screenRamme().dataset.periodepeker
        expect([p.id, x, draFra(el, x, radY(p.id))]).toEqual([p.id, x, viser])
        sett.add(viser)
      }
    }
    // Alle fire gestene forekommer, så sammenligningen prøver hver av dem.
    expect([...sett].sort()).toEqual(['flytt', 'markering', 'slutt', 'start'])
  })

  it('står ikke når et drag ikke gjør noe: i flervalg, mens D viser en dialog og med Shift, og følger med når det slås av og på', () => {
    const forrige = document.elementFromPoint
    document.elementFromPoint = () => knapp('a', '2026-12-16')
    const handtak = () => document.querySelectorAll('[data-periodehandtak]').length
    try {
      ctx = { ...ctx, flervalg: true }
      const { rerender } = render(<Rutenett />)
      peker('pointermove', knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))
      expect(screenRamme().dataset.periodepeker).toBeUndefined()
      expect(handtak()).toBe(0)
      expect(draFra(knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))).toBeUndefined()
      // «Velg flere» av: pekeren og håndtakene kommer uten at musen flyttes.
      ctx = { ...ctx, flervalg: false }
      rerender(<Rutenett />)
      expect(screenRamme().dataset.periodepeker).toBe('flytt')
      expect(handtak()).toBe(2)
      // Og på igjen.
      ctx = { ...ctx, flervalg: true }
      rerender(<Rutenett />)
      expect(screenRamme().dataset.periodepeker).toBeUndefined()
      expect(handtak()).toBe(0)
      // En dialog fra D.
      ctx = { ...ctx, flervalg: false }
      opptatt = true
      rerender(<Rutenett />)
      expect(screenRamme().dataset.periodepeker).toBeUndefined()
      expect(draFra(knapp('a', '2026-12-16'), midtI('2026-12-16'), radY('a'))).toBeUndefined()
      opptatt = undefined
      rerender(<Rutenett />)
      expect(screenRamme().dataset.periodepeker).toBe('flytt')
      // Shift holdt nede (klikkvalget): ingen gest, og pekeren følger tasten.
      peker('pointermove', knapp('a', '2026-12-16'), midtI('2026-12-16') + 1, radY('a'), 'mouse', { shiftKey: true })
      expect(screenRamme().dataset.periodepeker).toBeUndefined()
      fireEvent.keyUp(window, { key: 'Shift' })
      expect(screenRamme().dataset.periodepeker).toBe('flytt')
      fireEvent.keyDown(window, { key: 'Shift', shiftKey: true })
      expect(screenRamme().dataset.periodepeker).toBeUndefined()
    } finally {
      document.elementFromPoint = forrige
    }
  })

  it('følger med når det under musen endres uten en bevegelse (etter en lagring)', () => {
    const x = midtI('2026-12-20')
    const forrige = document.elementFromPoint
    document.elementFromPoint = () => knapp('a', '2026-12-20')
    try {
      const { rerender } = render(<Rutenett />)
      peker('pointermove', knapp('a', '2026-12-20'), x, radY('a'))
      expect(screenRamme().dataset.periodepeker).toBe('markering')
      statuser = { ...statuser, 'a|2026-12-20': 'hjemmekontor' }
      ctx = { ...ctx }
      rerender(<Rutenett />)
      expect(screenRamme().dataset.periodepeker).toBe('flytt')
    } finally {
      document.elementFromPoint = forrige
    }
  })
})

describe('markering av tomme celler (C3)', () => {
  it('markerer bakover over registrerte statuser og åpner statusvalget med datoene', () => {
    render(<Rutenett />)
    peker('pointerdown', knapp('b', '2026-12-20'), midtI('2026-12-20'), radY('b'))
    peker('pointermove', window, midtI('2026-12-17'), radY('b'))
    expect(document.querySelector('[data-periodemarkering]')).toBeTruthy()
    expect(document.querySelector('[data-periodedatoer]')?.textContent).toContain('17.–20. des.')
    expect(forhandsvis).not.toHaveBeenCalled()
    peker('pointerup', window, midtI('2026-12-17'), radY('b'))
    expect(apne.mock.calls[0]![0]).toEqual({ art: 'sett', medarbeider: 'b', status: '', fra: '2026-12-17', til: '2026-12-20' })
    expect(apne.mock.calls[0]![1].kilde).toBe('markering')
    expect(apne.mock.calls[0]![1].anker).toBe(knapp('b', '2026-12-17').parentElement)
  })

  it('ikke for en annens celler når den innloggede bare kan lese dem, og ikke i flervalg', () => {
    ctx = { ...ctx, bareLese: (p: string) => p === 'b' }
    const { unmount } = render(<Rutenett />)
    peker('pointerdown', knapp('b', '2026-12-20'), midtI('2026-12-20'), radY('b'))
    peker('pointermove', window, midtI('2026-12-17'), radY('b'))
    expect(document.querySelector('[data-periodemarkering]')).toBeNull()
    unmount()
    ctx = { ...ctx, bareLese: () => false, flervalg: true }
    render(<Rutenett />)
    peker('pointerdown', knapp('b', '2026-12-20'), midtI('2026-12-20'), radY('b'))
    peker('pointermove', window, midtI('2026-12-17'), radY('b'))
    expect(document.querySelector('[data-periodemarkering]')).toBeNull()
  })
})

const screenRamme = () => document.querySelector<HTMLElement>('[data-testid="ramme"]')!
