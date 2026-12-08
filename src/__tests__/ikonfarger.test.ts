/**
 * Ikoner som står ved siden av hverandre, i samme meny, fanerad eller liste,
 * har hver sin hovedfarge, så de skilles på fargen og ikke bare på formen
 * (docs/designsystem.md, «Ikoner»; Peder 8.12.2026, #796).
 *
 * Hovedfargen er fargen til den første fargede flaten i tegningen, som er
 * kroppen ikonet tegnes rundt. Grå (glass), papir og strek teller ikke: et
 * ikon uten farget flate er nøytralt og skilles fra de fargede.
 */
import { describe, expect, it } from 'vitest'
import { CHATIKON } from '../components/chat/chatvisning'
import { IKONER, type Ikondefinisjon, type Ikondel, type Ikonfarge, type Ikonnavn } from '../components/ikon/register'
import { ADMINVALG } from '../components/konto/adminvisning'
import { BRUKERROLLER } from '../components/konto/brukerroller'
import { FORSIDEMODULER } from '../forside/moduler'
import { KALENDERFANEDEFINISJONER } from '../personal/faner'
import { KALENDERIKONER } from '../personal/kalender/ikoner'

const NOYTRALE: ReadonlySet<Ikonfarge> = new Set(['glass', 'paper', 'i-ink', 'i-line', 'system'])
const FLATE = /^[fo]|^h$/

function forsteFarge(deler: readonly Ikondel[]): Ikonfarge | undefined {
  for (const del of deler) {
    const farge = del.t === 'g' ? forsteFarge(del.kids) : FLATE.test(del.role) && del.col && !NOYTRALE.has(del.col) ? del.col : undefined
    if (farge) return farge
  }
  return undefined
}

/** Hovedfargen til et ikon, eller `undefined` for et nøytralt. */
const hovedfarge = (def: Ikondefinisjon) => forsteFarge([...def.parts, ...(def.free ?? [])])

const tegning = (navn: string): Ikondefinisjon => {
  const def = (KALENDERIKONER as Record<string, Ikondefinisjon>)[navn] ?? IKONER[navn as Ikonnavn]
  if (!def) throw new Error(`Ukjent ikon: ${navn}`)
  return def
}

/**
 * Gruppene, i den rekkefølgen de står. Der appen har lista som data, hentes
 * den derfra; hovedmenyen, Fag og kontomenyen bygges i komponentene og står
 * her slik de vises.
 */
const GRUPPER: Record<string, readonly string[]> = {
  'Hovedmenyen': ['hjem', 'interp', 'fag', 'kalender', 'grupper', CHATIKON, 'foresla'],
  'Hovedmenyen, appen': ['ideoppgaver', 'shield'],
  'Fag': ['stoffregister', 'verktoy', 'star'],
  'Apputvikling': ['idea', 'oppgaver'],
  'Administrasjon': ADMINVALG.map((v) => v.ikon),
  'Kontomenyen': ['user', 'foresla', 'edit', 'gears', 'logout'],
  'Brukerrollene': BRUKERROLLER.map((r) => r.ikon),
  'Kalenderfanene': KALENDERFANEDEFINISJONER.map((f) => f.ikon),
  'Forsidens standardpaneler': Object.values(FORSIDEMODULER)
    .filter((m) => m.standard)
    .map((m) => m.ikon),
}

describe('ikonene som står sammen', () => {
  it.each(Object.entries(GRUPPER))('%s har ulike ikoner med hver sin hovedfarge', (_, ikoner) => {
    expect(new Set(ikoner).size).toBe(ikoner.length)
    const farger = ikoner.map((n) => hovedfarge(tegning(n))).filter(Boolean)
    expect(new Set(farger).size, ikoner.map((n) => `${n}: ${hovedfarge(tegning(n)) ?? 'nøytral'}`).join(', ')).toBe(farger.length)
  })

  it('finner kroppen, og hopper over grå flater og strek', () => {
    expect(hovedfarge(tegning('kalender'))).toBe('danger')
    expect(hovedfarge(tegning('keys'))).toBe('signal')
    expect(hovedfarge(tegning('lock'))).toBeUndefined()
  })
})
