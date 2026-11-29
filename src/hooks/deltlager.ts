/**
 * Tilstand som deles av alle stedene i appen som viser de samme valgene, for
 * én innlogget bruker og én sammenheng (som fagmiljøet eller rettighetene).
 * Brukes med `useDeltlager`, som `useSyncExternalStore`.
 *
 * - Et lager hentes første gang noen viser det, og deles så av alle som viser
 *   det samtidig.
 * - Et lager ingen viser, lukkes (etter at React har fått montere på nytt):
 *   det som ikke er sendt, sendes ikke, og svar som kommer etterpå, forkastes.
 * - Når en annen bruker tar et lager i bruk, lukkes alle lagrene til de andre
 *   brukerne med en gang, så ingenting en tidligere bruker satte i gang, kan
 *   sendes eller vises i den nye økten.
 */
import { useMemo, useSyncExternalStore } from 'react'

export abstract class Deltlager<T> {
  private readonly lyttere = new Set<() => void>()
  private lukking: ReturnType<typeof setTimeout> | null = null
  private startet = false
  private lukket = false
  private onLukket: () => void = () => undefined

  protected constructor(protected tilstand: T) {}

  /** Henter det lageret viser, første gang noen viser det. */
  protected abstract start(): void

  /** Om lageret fortsatt gjelder: et svar som kommer etter at det er lukket, forkastes. */
  protected get apent(): boolean {
    return !this.lukket
  }

  les = (): T => this.tilstand

  lytt = (lytter: () => void): (() => void) => {
    if (this.lukking) clearTimeout(this.lukking)
    this.lukking = null
    this.lyttere.add(lytter)
    if (!this.startet && !this.lukket) {
      this.startet = true
      this.start()
    }
    return () => {
      this.lyttere.delete(lytter)
      if (this.lyttere.size === 0 && !this.lukket) this.lukking = setTimeout(() => this.lyttere.size === 0 && this.lukk(), 0)
    }
  }

  protected sett(tilstand: T): void {
    if (this.lukket) return
    this.tilstand = tilstand
    for (const l of this.lyttere) l()
  }

  /** Lukker lageret med en gang: ingenting mer sendes eller vises fra det. */
  lukk(): void {
    if (this.lukking) clearTimeout(this.lukking)
    this.lukking = null
    if (this.lukket) return
    this.lukket = true
    this.onLukket()
  }

  /** Bare for registeret. */
  vedLukking(f: () => void): void {
    this.onLukket = f
  }
}

/**
 * Lagrene av ett slag, ett per eier (tjenesten, som byttes ut i testene),
 * bruker og sammenheng.
 */
export function lagerregister<E extends object, L extends Deltlager<unknown>>(lag: (eier: E, sammenheng: string, bruker: string) => L) {
  const etterEier = new WeakMap<E, Map<string, { bruker: string; lager: L }>>()
  return (eier: E, bruker: string, sammenheng: string): L => {
    let lagre = etterEier.get(eier)
    if (!lagre) etterEier.set(eier, (lagre = new Map()))
    // En annen bruker: alt den forrige satte i gang, stoppes.
    for (const [nokkel, l] of lagre)
      if (l.bruker !== bruker) {
        lagre.delete(nokkel)
        l.lager.lukk()
      }
    const nokkel = `${bruker}|${sammenheng}`
    const funnet = lagre.get(nokkel)
    if (funnet) return funnet.lager
    const lager = lag(eier, sammenheng, bruker)
    const map = lagre
    lager.vedLukking(() => {
      if (map.get(nokkel)?.lager === lager) map.delete(nokkel)
    })
    map.set(nokkel, { bruker, lager })
    return lager
  }
}

/** Tilstanden i lageret, eller `tom` uten lager. */
export function useDeltlager<T>(lager: Deltlager<T> | null, tom: T): T {
  const [lytt, les] = useMemo(
    () => (lager ? [lager.lytt, lager.les] : [() => () => undefined, () => tom]),
    // `tom` er en konstant hos den som kaller.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [lager],
  )
  return useSyncExternalStore(lytt, les)
}
