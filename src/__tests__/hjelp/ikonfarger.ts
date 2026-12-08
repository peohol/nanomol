/**
 * Hovedfargen til et ikon, til testene av at ikoner som står sammen, har hver
 * sin farge (docs/designsystem.md, «Ikoner»; #796).
 *
 * Hovedfargen er fargen til den første fargede flaten i tegningen, som er
 * kroppen ikonet tegnes rundt. Grå (glass), papir og strek teller ikke: et
 * ikon uten farget flate er nøytralt og skilles fra de fargede.
 */
import { expect } from 'vitest'
import { IKONER, type Ikondefinisjon, type Ikondel, type Ikonfarge, type Ikonnavn } from '../../components/ikon/register'
import { KALENDERIKONER } from '../../personal/kalender/ikoner'

const NOYTRALE: ReadonlySet<Ikonfarge> = new Set(['glass', 'paper', 'i-ink', 'i-line', 'system'])
const FLATE = /^[fo]|^h$/

function forsteFarge(deler: readonly Ikondel[]): Ikonfarge | undefined {
  for (const del of deler) {
    const farge = del.t === 'g' ? forsteFarge(del.kids) : FLATE.test(del.role) && del.col && !NOYTRALE.has(del.col) ? del.col : undefined
    if (farge) return farge
  }
  return undefined
}

function tegning(navn: string): Ikondefinisjon {
  const def = (KALENDERIKONER as Record<string, Ikondefinisjon>)[navn] ?? IKONER[navn as Ikonnavn]
  if (!def) throw new Error(`Ukjent ikon: ${navn}`)
  return def
}

/** Hovedfargen til ikonet med navnet, fra registeret eller kalenderens egne; `undefined` for et nøytralt. */
export const hovedfarge = (navn: string) => {
  const def = tegning(navn)
  return forsteFarge([...def.parts, ...(def.free ?? [])])
}

/** Ikonene er ulike, og de fargede har hver sin hovedfarge. */
export function forventHverSinFarge(ikoner: readonly string[]) {
  expect(ikoner.length, 'ingen ikoner å sjekke').toBeGreaterThan(1)
  expect(new Set(ikoner).size, `samme ikon to ganger: ${ikoner.join(', ')}`).toBe(ikoner.length)
  const farger = ikoner.map(hovedfarge).filter(Boolean)
  expect(new Set(farger).size, ikoner.map((n) => `${n}: ${hovedfarge(n) ?? 'nøytral'}`).join(', ')).toBe(farger.length)
}

/** Ikonene foran valgene i en liste i DOM-en, i rekkefølgen de står. */
export const ikonene = (liste: Element, valg = ':scope > li') =>
  [...liste.querySelectorAll(valg)].map((v) => v.querySelector('svg[data-ikon]')?.getAttribute('data-ikon')).filter((n): n is string => !!n)
