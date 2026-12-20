// @vitest-environment jsdom
/**
 * Livstegnet i livssyklusen (`src/meldinger/livssyklus.ts`): hvor ofte det
 * går mens fanen er synlig, og hvilen når ingen rører appen. Runden prøves i
 * `sendeko.test.ts`, og chattens faste livstegn (tilgangen som tas) i
 * `gruppechat.sanntid.test.ts`.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { I_BRUK_MS, lagLivssyklus, type Livssyklus, type Oppkobling } from '../meldinger/livssyklus'

const LIVSTEGN_MS = 45_000
const HVILE_MS = 5 * 60_000
const TIME = 60 * 60_000

let liv: Livssyklus
let synlig = true

beforeEach(() => {
  vi.useFakeTimers()
  synlig = true
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => (synlig ? 'visible' : 'hidden') })
})

afterEach(() => {
  liv.stopp()
  vi.useRealTimers()
  Reflect.deleteProperty(document, 'visibilityState')
})

/** Starter en livssyklus og teller hvor mange ganger den henter. */
function startet(valg: Partial<Oppkobling> = {}) {
  const hentet = { antall: 0 }
  liv = lagLivssyklus()
  liv.start({
    abonner: () => () => undefined,
    vedRinging: () => undefined,
    vedStatus: () => undefined,
    livstegnMs: LIVSTEGN_MS,
    vedSynlig: () => void hentet.antall++,
    vedPaNett: () => undefined,
    vedAvNett: () => undefined,
    ...valg,
  })
  return hentet
}

const ror = (hendelse = 'pointermove') => window.dispatchEvent(new Event(hendelse))

describe('livstegnet uten hvile (chatten)', () => {
  it('går hvert 45. sekund mens fanen er synlig, også når ingen rører appen', () => {
    const hentet = startet()
    vi.advanceTimersByTime(TIME)
    expect(hentet.antall).toBe(80)
  })

  it('går ikke mens fanen er skjult, og henter når den blir synlig igjen', () => {
    const hentet = startet()
    synlig = false
    vi.advanceTimersByTime(TIME)
    expect(hentet.antall).toBe(0)
    synlig = true
    document.dispatchEvent(new Event('visibilitychange'))
    expect(hentet.antall).toBe(1)
  })
})

describe('livstegnet med hvile (nanomeldingene)', () => {
  it('går hvert 45. sekund mens noen bruker appen', () => {
    const hentet = startet({ hvilelivstegnMs: HVILE_MS })
    for (let i = 0; i < 80; i++) {
      vi.advanceTimersByTime(LIVSTEGN_MS - 1000)
      ror(['pointermove', 'keydown', 'wheel', 'touchstart', 'pointerdown'][i % 5])
      vi.advanceTimersByTime(1000)
    }
    expect(hentet.antall).toBe(80)
  })

  it('går minst hvert femte minutt når ingen har rørt appen på en stund: 14 kall i timen i stedet for 80', () => {
    const hentet = startet({ hvilelivstegnMs: HVILE_MS })
    // De to første minuttene er appen i bruk (den ble nettopp åpnet).
    vi.advanceTimersByTime(I_BRUK_MS)
    expect(hentet.antall).toBe(2)
    hentet.antall = 0
    vi.advanceTimersByTime(TIME)
    expect(hentet.antall).toBeGreaterThanOrEqual(13)
    expect(hentet.antall).toBeLessThanOrEqual(14)
  })

  it('lar aldri mer enn fem minutter gå mellom to livstegn under hvilen', () => {
    const hentet = startet({ hvilelivstegnMs: HVILE_MS })
    let sist = Date.now()
    let lengst = 0
    for (let t = 0; t < TIME; t += LIVSTEGN_MS) {
      const for_ = hentet.antall
      vi.advanceTimersByTime(LIVSTEGN_MS)
      if (hentet.antall > for_) {
        lengst = Math.max(lengst, Date.now() - sist)
        sist = Date.now()
      }
    }
    expect(lengst).toBeLessThanOrEqual(HVILE_MS)
    expect(lengst).toBeGreaterThan(HVILE_MS - LIVSTEGN_MS)
  })

  it('henter med en gang brukeren er tilbake etter en hvil, og går så hvert 45. sekund igjen', () => {
    const hentet = startet({ hvilelivstegnMs: HVILE_MS })
    vi.advanceTimersByTime(I_BRUK_MS + 2 * LIVSTEGN_MS)
    const for_ = hentet.antall
    ror('keydown')
    expect(hentet.antall).toBe(for_ + 1)
    // Flere bevegelser like etter gir ingen flere kall.
    ror()
    ror()
    expect(hentet.antall).toBe(for_ + 1)
    vi.advanceTimersByTime(LIVSTEGN_MS)
    expect(hentet.antall).toBe(for_ + 2)
  })

  it('henter ikke når brukeren er tilbake rett etter et livstegn', () => {
    const hentet = startet({ hvilelivstegnMs: HVILE_MS })
    // Hviler: vent til et livstegn har gått.
    vi.advanceTimersByTime(I_BRUK_MS)
    let for_ = hentet.antall
    while (hentet.antall === for_) vi.advanceTimersByTime(LIVSTEGN_MS)
    for_ = hentet.antall
    vi.advanceTimersByTime(1000)
    ror()
    expect(hentet.antall).toBe(for_)
  })

  it('hviler ikke når livstegnet er eneste vei til det som er nytt (sanntiden står ikke)', () => {
    const tilkoblet = { verdi: false }
    const hentet = startet({ hvilelivstegnMs: HVILE_MS, utenHvile: () => !tilkoblet.verdi })
    vi.advanceTimersByTime(TIME)
    expect(hentet.antall).toBe(80)
    tilkoblet.verdi = true
    hentet.antall = 0
    vi.advanceTimersByTime(TIME)
    expect(hentet.antall).toBeLessThanOrEqual(14)
  })

  it('går ikke mens fanen er skjult, og lytter ikke etter stoppet', () => {
    const hentet = startet({ hvilelivstegnMs: HVILE_MS })
    synlig = false
    vi.advanceTimersByTime(TIME)
    ror()
    expect(hentet.antall).toBe(0)
    synlig = true
    liv.stopp()
    vi.advanceTimersByTime(TIME)
    ror()
    expect(hentet.antall).toBe(0)
  })
})
